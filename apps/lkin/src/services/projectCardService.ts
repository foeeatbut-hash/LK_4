/**
 * Запросы карточки проекта и своих полей (server/routes/projectCard.ts).
 *
 * Отказ сервера приходит исключением `WriteRefusal` с телом целиком: экрану нужны код и
 * перечень полей, которые успел изменить коллега.
 */
import { ENV_CONFIG } from '../config/env';
import { WriteRefusal, type Project } from './dataService';
import type { ProjectCardChanges, ProjectCardField, ProjectFieldType } from '../../shared/projectCard';

export interface ProjectCardData { project: Project & { origin?: string }; fields: ProjectCardField[] }
export interface ProjectChange { id: string; code: string; title: string; was: string; became: string; by: string; at: string }
export interface OwnProjectField { ownId: string; code: string; title: string; type: ProjectFieldType; unit?: string; options?: string[]; archived: boolean; rev: number }
export interface OwnFieldDraft { title: string; type: ProjectFieldType; unit: string; options: string[] }

async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENV_CONFIG.apiUrl}${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => { throw new Error('Нет связи с программой. Повторите ещё раз.'); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new WriteRefusal(response.status, data, data?.error || `Сервер отказал (код ${response.status})`);
  return data as T;
}

const at = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/card`;

export const projectCardService = {
  card: (projectId: string) => call<ProjectCardData>('GET', at(projectId)),
  history: async (projectId: string) => (await call<{ changes: ProjectChange[] }>('GET', `${at(projectId)}/history`)).changes,
  save: (projectId: string, changes: ProjectCardChanges, allowDuplicateCode = false) =>
    call<ProjectCardData>('PUT', at(projectId), { changes, duplicateCode: allowDuplicateCode ? 'allow' : 'ask' }),
  ownFields: async () => (await call<{ own: OwnProjectField[] }>('GET', '/project-fields')).own,
  addField: (draft: OwnFieldDraft) => call('POST', '/project-fields', draft),
  editField: (field: OwnProjectField, patch: { title?: string; unit?: string; options?: string[]; archived?: boolean }) =>
    call('PUT', `/project-fields/${encodeURIComponent(field.ownId)}`, { rev: field.rev, ...patch }),
};
