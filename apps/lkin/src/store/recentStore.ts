/**
 * Где живёт список недавних вещей.
 *
 * Правила — в src/lib/recentDocs.ts, здесь только хранение: список у каждого
 * свой, личная настройка (src/lib/userPrefs.ts). Продолжить вчерашний документ
 * человек должен с любого компьютера; коллегам список не виден.
 *
 * Один список на все четыре редактора Flux Office. Заводить по списку на
 * редактор значило бы, что «недавние» в таблице и в просмотре разные, и
 * человек ищет документ там, где его нет.
 */
import { create } from 'zustand';
import { getPref, legacyPref, onPref, setPref } from '../lib/userPrefs';
import { addRecent, forgetRecent, type RecentDoc } from '../lib/recentDocs';

const KEY = 'shell.recentDocs';
legacyPref(KEY, 'flux_recent_docs');

/**
 * Документы Конструктора (?doc=, ?fromFile=) уходят вместе с ним: Flux Office
 * правит файлы. Такая запись в Пуске вела бы в никуда — отбрасываем при чтении
 */
const live = (d: RecentDoc): boolean => !!d && typeof d.href === 'string' && !/[?&](doc|fromFile)=/.test(d.href);

const read = (): RecentDoc[] => {
  const list = getPref<RecentDoc[]>(KEY, []);
  return Array.isArray(list) ? list.filter(live) : [];
};

interface RecentState {
  docs: RecentDoc[];
  /** Запомнить открытое: зовётся самим редактором, когда документ уже назван */
  remember: (doc: RecentDoc) => void;
  forget: (href: string) => void;
}

export const useRecentStore = create<RecentState>((set, get) => ({
  docs: read(),
  remember: (doc) => {
    const docs = addRecent(get().docs, doc);
    if (docs === get().docs) return;
    setPref(KEY, docs);
    set({ docs });
  },
  forget: (href) => {
    const docs = forgetRecent(get().docs, href);
    setPref(KEY, docs);
    set({ docs });
  },
}));

onPref(KEY, () => useRecentStore.setState({ docs: read() }));

/** Короткий путь для редакторов: звать из useEffect, когда имя уже известно */
export function rememberDoc(doc: RecentDoc): void {
  useRecentStore.getState().remember(doc);
}
