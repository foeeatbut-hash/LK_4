/**
 * «Каталог» на экране: одна библиотека изделий на проект для всех окон.
 *
 * Другим программам нужен `useProductLibrary(projectId)`: null, пока каталог
 * загружается, дальше поиск, подбор и разбор марок (catalog/products/library.ts).
 * Правка коллеги приходит событием catalog:changed, на случай обрыва список
 * перечитывается при возврате в окно.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { productService, type ProductAction, type ProductRights, type ProductsView } from '../services/productService';
import { ProductLibrary, buildProductBase, type ProductBase, type ProductData, type ProductRecord } from '../../catalog/products/library';

export interface ProductState { library: ProductLibrary | null; records: ProductRecord[]; can: ProductRights; error: string }
const EMPTY: ProductState = { library: null, records: [], can: { common: false, project: false }, error: '' };

interface Store {
  byProject: Record<string, ProductState>;
  load: (projectId: string) => Promise<void>;
  /** Записать и сразу показать записанное. Отдаёт id записей в порядке отправки */
  write: (projectId: string, action: ProductAction) => Promise<{ ids: string[]; records: ProductRecord[] }>;
}

let base: Promise<ProductBase> | null = null;
/** Готовые изделия — почти мегабайт: грузятся отдельным куском и только когда нужны */
const productBase = () => {
  base ||= import('../../catalog/products/data.json').then((m) => buildProductBase((m.default || m) as unknown as ProductData));
  base.catch(() => { base = null; });
  return base;
};
/** Номер последнего запроса: опоздавший ответ не затирает более свежий */
const turn = new Map<string, number>();

export const useProductStore = create<Store>((set, get) => {
  const show = async (projectId: string, view: ProductsView) => {
    const ready = await productBase();
    set((s) => {
      const was = s.byProject[projectId];
      // Ничего не изменилось: библиотека та же, экран не перерисовывается
      const same = was?.library && !was.error && JSON.stringify([was.records, was.can]) === JSON.stringify([view.records, view.can]);
      return same ? s : { byProject: { ...s.byProject, [projectId]: { library: new ProductLibrary(ready, view.records), records: view.records, can: view.can, error: '' } } };
    });
  };
  return {
    byProject: {},
    load: async (projectId) => {
      const mine = (turn.get(projectId) || 0) + 1;
      turn.set(projectId, mine);
      try {
        const [view] = await Promise.all([productService.load(projectId), productBase()]);
        if (turn.get(projectId) === mine) await show(projectId, view);
      } catch (e: any) {
        if (turn.get(projectId) === mine) set((s) => ({ byProject: { ...s.byProject, [projectId]: { ...(s.byProject[projectId] || EMPTY), error: e?.message || 'Каталог не загрузился' } } }));
      }
    },
    write: async (projectId, action) => {
      try {
        const view = await productService.write(projectId, action);
        turn.set(projectId, (turn.get(projectId) || 0) + 1);
        await show(projectId, view);
        return { ids: view.ids, records: view.records };
      } catch (e) { void get().load(projectId); throw e; }
    },
  };
});

/** Состояние каталога проекта; '' — только общая база */
export function useProducts(projectId: string): ProductState {
  const state = useProductStore((s) => s.byProject[projectId]);
  useEffect(() => {
    const load = () => void useProductStore.getState().load(projectId);
    load();
    const changed = (e: Event) => { const of = (e as CustomEvent).detail?.projectId; if (!of || of === projectId) load(); };
    window.addEventListener('socket:catalog:changed', changed);
    window.addEventListener('focus', load);
    return () => { window.removeEventListener('socket:catalog:changed', changed); window.removeEventListener('focus', load); };
  }, [projectId]);
  return state || EMPTY;
}

export const useProductLibrary = (projectId?: string | null): ProductLibrary | null => useProducts(projectId || '').library;
