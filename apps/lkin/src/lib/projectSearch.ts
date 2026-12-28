/** Общий поиск по проекту (Ctrl+K). Ищет сервер: программы держат у себя только видимую часть своих списков. */
export interface SearchHit { kind: string; id: string; title: string; subtitle: string; route: string; score: number }

export async function fetchSearch(q: string, projectId?: string): Promise<SearchHit[]> {
  try {
    const query = new URLSearchParams({ q, ...(projectId ? { projectId } : {}) });
    const r = await fetch(`/api/search?${query}`);
    return r.ok ? (await r.json()).hits || [] : [];
  } catch (_) { return []; }
}
