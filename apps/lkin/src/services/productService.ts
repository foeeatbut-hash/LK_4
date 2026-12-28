/** Запросы «Каталога» (server/routes/products.ts). Отказ сервера приходит исключением `WriteRefusal`. */
import { ENV_CONFIG } from '../config/env';
import { WriteRefusal } from './dataService';
import type { Base, ProductRecord } from '../../catalog/products/library';

/** Предел одной записи на сервере (server/products.ts, MAX_RECORDS) */
export const MAX_IMPORT = 1000;
export interface ProductRights { common: boolean; project: boolean }
export interface ProductsView { records: ProductRecord[]; can: ProductRights }
/** Без id запись новая */
export type ProductDraft = Omit<ProductRecord, 'id' | 'version' | 'base'> & { id?: string; version?: number };
export interface RecordRef { id: string; version: number }

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENV_CONFIG.apiUrl}/catalog/products${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => { throw new Error('Нет связи с программой. Повторите ещё раз.'); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new WriteRefusal(response.status, data, data?.error || `Сервер отказал (код ${response.status})`);
  return data as T;
}

export type ProductAction =
  | { kind: 'save'; base: Base; records: ProductDraft[] }
  | { kind: 'remove' | 'restore'; base: Base; records: RecordRef[] }
  | { kind: 'to-common'; base: 'project'; records: [RecordRef] };

export const productService = {
  load: (projectId: string) => call<ProductsView>('GET', projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''),
  write: (projectId: string, { kind, base, records }: ProductAction) => call<ProductsView & { ids: string[] }>('POST', `/${kind}`, { projectId, base, records }),
};
