/**
 * Состояние «Тегирования»: обзор проекта и справочники. Хранилище не знает об
 * экранах: вкладки читают его и просят перечитать после своих записей.
 */
import { create } from 'zustand';
import type { DictMap, Dictionary } from '../tagging/engine';
import { base, call, errorText, type Overview } from '../tagging/api';

interface TaggingState {
  projectId: string;
  overview: Overview | null;
  dicts: DictMap;
  loading: boolean;
  error: string;
  load: (projectId: string) => Promise<void>;
  reload: () => Promise<void>;
  reloadDicts: () => Promise<void>;
}

export const useTaggingStore = create<TaggingState>((set, get) => ({
  projectId: '',
  overview: null,
  dicts: {},
  loading: false,
  error: '',
  async load(projectId) {
    set({ projectId, loading: true, error: '', overview: get().projectId === projectId ? get().overview : null });
    try {
      const overview = await call<Overview>('GET', `${base(projectId)}/overview`);
      if (get().projectId !== projectId) return;
      set({ overview, loading: false });
      await get().reloadDicts();
    } catch (e) { set({ loading: false, error: errorText(e) }); }
  },
  async reload() {
    const projectId = get().projectId;
    if (!projectId) return;
    try { set({ overview: await call<Overview>('GET', `${base(projectId)}/overview`), error: '' }); } catch (e) { set({ error: errorText(e) }); }
  },
  async reloadDicts() {
    const { projectId, overview } = get();
    if (!projectId || !overview) return;
    const out: DictMap = {};
    // проектный справочник перекрывает библиотечный с тем же кодом
    const sorted = [...overview.dictionaries].sort((a, b) => (a.projectId ? 1 : 0) - (b.projectId ? 1 : 0));
    await Promise.all(sorted.map(async (d) => {
      try {
        const r = await call<{ dictionary: Dictionary }>('GET', `${base(projectId)}/dictionaries/${d.id}`);
        if (!out[d.code] || d.projectId) out[d.code] = r.dictionary;
      } catch { /* справочник не прочитан: сегменты покажут «не найден» */ }
    }));
    if (get().projectId === projectId) set({ dicts: out });
  },
}));
