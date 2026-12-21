/**
 * Клиент «Тегирования»: запросы к `/api/projects/:id/tagging/…` и типы ответов.
 * Токен подставляет общая обёртка fetch (src/config/env.ts).
 */
import type { Issue, MigrationPlan, PlanRow, Resolution, SchemeDef, TagOverride } from './engine';

export class TaggingError extends Error {
  status: number;
  issues?: Issue[];
  /** Весь ответ сервера: код отказа и подробности (пакет реестра: rollbackChain, conflicts) */
  body?: any;
  constructor(message: string, status: number, issues?: Issue[], body?: any) { super(message); this.status = status; this.issues = issues; this.body = body; }
}

export async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!r.ok) throw new TaggingError(String(data?.error || data?.message || `Ошибка сервера: ${r.status}`), r.status, data?.issues, data);
  return data as T;
}

export const base = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/tagging`;

export interface VersionInfo { id: string; version: string; status: 'draft' | 'published' | 'archived'; changelog: string; approvalRef: string; checksum: string; rev: number; publishedAt: string | null; updatedAt: string }
export interface SchemeInfo { id: string; projectId: string | null; code: string; name: string; objectType: string; extendsId: string | null; archived: boolean; rev: number; versions: VersionInfo[] }
export interface BindingInfo { id?: string; objectType: string; discipline: string; schemeId: string; pinnedVersion: string; isDefault: boolean }
export interface DictInfo { id: string; projectId: string | null; code: string; name: string; external: boolean; rev: number; count: number }
export interface Overview {
  contract: string;
  schemes: SchemeInfo[];
  bindings: BindingInfo[];
  bindingIssues: string[];
  dictionaries: DictInfo[];
  counts: { items: number; aliases: number; migrations: number };
}

export interface SchemeDetail { scheme: SchemeInfo & { overlay: unknown }; versions: Array<VersionInfo & { definition: SchemeDef }> }

export interface ItemRow {
  id: string; objectType: string; schemeId: string | null; schemeVersion: string; attrs: Record<string, string>; values: Record<string, string>; tag: string; parentId: string | null;
  status: 'draft' | 'active' | 'frozen' | 'issued' | 'retired'; override: TagOverride | null; docs: number; rev: number; updatedAt: string;
  issues: Array<{ code: string; severity: 'error' | 'warning'; segment?: string; message: string; hint?: string }>;
}
export interface ItemsResponse { total: number; items: ItemRow[]; summary: { all: number; errors: number; warnings: number; exceptions: number; frozen: number; duplicates: number; gaps: number } }

export interface MigrationView {
  id: string; status: 'planned' | 'applied' | 'rolledback'; fromVersion: string; toVersion: string; source: 'sandbox' | 'registry';
  summary: MigrationPlan['summary']; ready: boolean; rows: PlanRow[]; options: { includeFrozen?: boolean; resolutions: Resolution[]; segmentMap?: Record<string, string>; codeMap?: Record<string, Record<string, string>> };
}
export interface MigrationListItem { id: string; schemeId: string; fromVersion: string; toVersion: string; source: string; status: string; summary: Partial<MigrationPlan['summary']>; createdAt: string; appliedAt: string | null }

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'Не удалось выполнить запрос');
