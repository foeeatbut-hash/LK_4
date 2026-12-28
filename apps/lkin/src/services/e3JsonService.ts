import { ENV_CONFIG } from '../config/env';
import type { JsonDoc, JsonPatch } from '../../e3/jsonSettings';

async function call(projectId: string, patch?: JsonPatch): Promise<JsonDoc> {
  let res: Response;
  try {
    res = await fetch(`${ENV_CONFIG.apiUrl}/projects/${encodeURIComponent(projectId)}/e3-json`, {
      cache: 'no-store', ...(patch ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) } : {}),
    });
  } catch { throw new Error('LK-in на этом компьютере не отвечает'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}
/** Настройки выгрузки JSON, выбранные решения и отметки о выгрузке: одна запись на проект */
export const e3JsonService = { load: (projectId: string) => call(projectId), patch: (projectId: string, patch: JsonPatch) => call(projectId, patch) };
